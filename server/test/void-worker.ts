import securityHeadersMiddleware from "../middleware/00.security-headers";
import corsMiddleware from "../middleware/01.cors";
import adminAccessMiddleware from "../middleware/02.admin-access";
import {
  OPTIONS as analyticsInstallFailureOptions,
  POST as analyticsInstallFailurePost,
} from "../routes/analytics/install-failure";
import {
  DELETE as apiCatchAllDelete,
  GET as apiCatchAllGet,
  PATCH as apiCatchAllPatch,
  POST as apiCatchAllPost,
  PUT as apiCatchAllPut,
} from "../routes/api/[...path]";
import {
  DELETE as apiAppSuggestionsDelete,
  GET as apiAppSuggestionsGet,
  OPTIONS as apiAppSuggestionsOptions,
  PATCH as apiAppSuggestionsPatch,
  POST as apiAppSuggestionsPost,
  PUT as apiAppSuggestionsPut,
} from "../routes/api/app-suggestions";
import {
  DELETE as apiCrashReportsDelete,
  GET as apiCrashReportsGet,
  PATCH as apiCrashReportsPatch,
  POST as apiCrashReportsPost,
  PUT as apiCrashReportsPut,
} from "../routes/api/crash-reports";
import { GET as apkFileGet } from "../routes/apk/[file]";
import { GET as artFileGet } from "../routes/art/[file]";
import { GET as authCliGet } from "../routes/auth/cli";
import { GET as catalogFileGet } from "../routes/catalog/[file]";
import { GET as healthGet } from "../routes/health";
import { GET as oembedGet } from "../routes/oembed.json";
import { GET as pointerGet } from "../routes/pointer.json";
import { GET as robotsGet } from "../routes/robots.txt";
import { GET as sitemapGet } from "../routes/sitemap.xml";
import {
  GET as statsFileGet,
  OPTIONS as statsFileOptions,
} from "../routes/stats/[file]";
import { GET as tshopApkGet } from "../routes/tshop.apk";
import { jsonResponse } from "../src/http";
import type { Env } from "../src/types";

const API_PREFIX = "/api/";

const MIDDLEWARES: ReadonlyArray<VoidMiddleware> = [
  securityHeadersMiddleware,
  corsMiddleware,
  adminAccessMiddleware,
];

const API_CATCH_ALL_MODULE: RouteModule = {
  GET: apiCatchAllGet as unknown as VoidHandler,
  POST: apiCatchAllPost as unknown as VoidHandler,
  PUT: apiCatchAllPut as unknown as VoidHandler,
  PATCH: apiCatchAllPatch as unknown as VoidHandler,
  DELETE: apiCatchAllDelete as unknown as VoidHandler,
};

const EXACT_ROUTES: ReadonlyMap<string, RouteModule> = new Map<
  string,
  RouteModule
>([
  ["/health", { GET: healthGet as unknown as VoidHandler }],
  ["/tshop.apk", { GET: tshopApkGet as unknown as VoidHandler }],
  ["/pointer.json", { GET: pointerGet as unknown as VoidHandler }],
  [
    "/analytics/install-failure",
    {
      POST: analyticsInstallFailurePost as unknown as VoidHandler,
      OPTIONS: analyticsInstallFailureOptions as unknown as VoidHandler,
    },
  ],
  [
    "/api/crash-reports",
    {
      GET: apiCrashReportsGet as unknown as VoidHandler,
      POST: apiCrashReportsPost as unknown as VoidHandler,
      PUT: apiCrashReportsPut as unknown as VoidHandler,
      PATCH: apiCrashReportsPatch as unknown as VoidHandler,
      DELETE: apiCrashReportsDelete as unknown as VoidHandler,
    },
  ],
  [
    "/api/app-suggestions",
    {
      GET: apiAppSuggestionsGet as unknown as VoidHandler,
      POST: apiAppSuggestionsPost as unknown as VoidHandler,
      PUT: apiAppSuggestionsPut as unknown as VoidHandler,
      PATCH: apiAppSuggestionsPatch as unknown as VoidHandler,
      DELETE: apiAppSuggestionsDelete as unknown as VoidHandler,
      OPTIONS: apiAppSuggestionsOptions as unknown as VoidHandler,
    },
  ],
  ["/auth/cli", { GET: authCliGet as unknown as VoidHandler }],
  ["/oembed.json", { GET: oembedGet as unknown as VoidHandler }],
  ["/robots.txt", { GET: robotsGet as unknown as VoidHandler }],
  ["/sitemap.xml", { GET: sitemapGet as unknown as VoidHandler }],
]);

const SINGLE_SEGMENT_PREFIX_ROUTES: ReadonlyArray<{
  prefix: string;
  paramName: string;
  module: RouteModule;
}> = [
  {
    prefix: "/apk/",
    paramName: "file",
    module: { GET: apkFileGet as unknown as VoidHandler },
  },
  {
    prefix: "/catalog/",
    paramName: "file",
    module: { GET: catalogFileGet as unknown as VoidHandler },
  },
  {
    prefix: "/art/",
    paramName: "file",
    module: { GET: artFileGet as unknown as VoidHandler },
  },
  {
    prefix: "/stats/",
    paramName: "file",
    module: {
      GET: statsFileGet as unknown as VoidHandler,
      OPTIONS: statsFileOptions as unknown as VoidHandler,
    },
  },
];

type VoidMiddleware = typeof securityHeadersMiddleware;
type VoidHandler = (context: VoidContext) => Response | Promise<Response>;

interface RouteModule {
  GET?: VoidHandler;
  HEAD?: VoidHandler;
  POST?: VoidHandler;
  PUT?: VoidHandler;
  PATCH?: VoidHandler;
  DELETE?: VoidHandler;
  OPTIONS?: VoidHandler;
}

interface MatchedRoute {
  module: RouteModule;
  params: Record<string, string>;
}

interface VoidContext {
  req: {
    raw: Request;
    method: string;
    url: string;
    param: (name: string) => string | undefined;
  };
  env: Env;
  executionCtx: ExecutionContext;
  res: Response;
  redirect: (location: string, status?: number) => Response;
}

/**
 * Test-only Worker entry point that executes the actual Void middleware chain
 * (`server/middleware/*`) and Void route handlers (`server/routes/**`) without
 * duplicating production routing logic.
 */
const voidWorker = {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    const matched = matchRoute(pathname);
    const params = matched?.params ?? {};

    const context: VoidContext = {
      req: {
        raw: request,
        method: request.method,
        url: request.url,
        param: (name: string) => params[name],
      },
      env,
      executionCtx: ctx,
      res: jsonResponse({ error: "not_found" }, 404),
      redirect: (location: string, status = 302) =>
        new Response(null, { status, headers: { Location: location } }),
    };

    const dispatch = async (index: number): Promise<void> => {
      const middleware = MIDDLEWARES[index];
      if (middleware) {
        const result = await middleware(
          context as unknown as Parameters<VoidMiddleware>[0],
          () => dispatch(index + 1),
        );
        if (result !== undefined) {
          context.res = result;
        }
        return;
      }

      if (!matched) {
        context.res = jsonResponse({ error: "not_found" }, 404);
        return;
      }

      context.res = await invokeRouteModule(matched.module, context);
    };

    await dispatch(0);
    return context.res;
  },
} satisfies ExportedHandler<Env>;

export default voidWorker;

function matchRoute(pathname: string): MatchedRoute | null {
  const exact = EXACT_ROUTES.get(pathname);
  if (exact) {
    return { module: exact, params: {} };
  }

  for (const route of SINGLE_SEGMENT_PREFIX_ROUTES) {
    if (pathname.startsWith(route.prefix)) {
      const rest = pathname.slice(route.prefix.length);
      if (rest.length > 0 && !rest.includes("/")) {
        return {
          module: route.module,
          params: { [route.paramName]: rest },
        };
      }
    }
  }

  if (pathname.startsWith(API_PREFIX)) {
    return {
      module: API_CATCH_ALL_MODULE,
      params: { path: pathname.slice(API_PREFIX.length) },
    };
  }

  return null;
}

async function invokeRouteModule(
  module: RouteModule,
  context: VoidContext,
): Promise<Response> {
  const method = context.req.method.toUpperCase();
  const handler = resolveMethodHandler(module, method);
  if (handler) {
    return await handler(context);
  }

  const allowedMethods = listAllowedMethods(module);
  return jsonResponse({ error: "method_not_allowed" }, 405, {
    Allow: allowedMethods.join(", "),
  });
}

function resolveMethodHandler(
  module: RouteModule,
  method: string,
): VoidHandler | undefined {
  switch (method) {
    case "GET":
      return module.GET;
    case "HEAD":
      return module.HEAD ?? module.GET;
    case "POST":
      return module.POST;
    case "PUT":
      return module.PUT;
    case "PATCH":
      return module.PATCH;
    case "DELETE":
      return module.DELETE;
    case "OPTIONS":
      return module.OPTIONS;
    default:
      return undefined;
  }
}

function listAllowedMethods(module: RouteModule): Array<string> {
  const allowed: Array<string> = [];
  if (module.GET) {
    allowed.push("GET", "HEAD");
  } else if (module.HEAD) {
    allowed.push("HEAD");
  }
  if (module.POST) {
    allowed.push("POST");
  }
  if (module.PUT) {
    allowed.push("PUT");
  }
  if (module.PATCH) {
    allowed.push("PATCH");
  }
  if (module.DELETE) {
    allowed.push("DELETE");
  }
  allowed.push("OPTIONS");
  return allowed;
}
