const CORS_ORIGIN = "*";
const CORS_ALLOW_METHODS = "GET, HEAD, OPTIONS";
const CORS_ALLOW_HEADERS = "Range, If-None-Match";
const ANALYTICS_CORS_ALLOW_METHODS = "POST, OPTIONS";
const ANALYTICS_CORS_ALLOW_HEADERS = "Content-Type";
const ADMIN_CORS_ALLOW_METHODS = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS";
const ADMIN_CORS_ALLOW_HEADERS =
  "Authorization, Content-Type, Range, If-None-Match, Cf-Access-Jwt-Assertion";
const CORS_MAX_AGE = "86400";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

// Keep the static asset policy in public/_headers in sync (including /demo).
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Content-Security-Policy":
    "base-uri 'self'; object-src 'none'; frame-ancestors 'self'",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

export function withSecurityHeaders(response: Response): Response {
  // Asset responses can have immutable headers. Keep the original body stream.
  const result = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!result.headers.has(name)) {
      result.headers.set(name, value);
    }
  }
  return result;
}

export function corsPreflightResponse(): Response {
  const headers = new Headers({
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": CORS_ALLOW_METHODS,
    "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
    "Access-Control-Max-Age": CORS_MAX_AGE,
  });
  return new Response(null, { status: 204, headers });
}

export function analyticsCorsPreflightResponse(): Response {
  const headers = new Headers({
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": ANALYTICS_CORS_ALLOW_METHODS,
    "Access-Control-Allow-Headers": ANALYTICS_CORS_ALLOW_HEADERS,
    "Access-Control-Max-Age": CORS_MAX_AGE,
  });
  return new Response(null, { status: 204, headers });
}

export function adminCorsPreflightResponse(): Response {
  const headers = new Headers({
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": ADMIN_CORS_ALLOW_METHODS,
    "Access-Control-Allow-Headers": ADMIN_CORS_ALLOW_HEADERS,
    "Access-Control-Max-Age": CORS_MAX_AGE,
  });
  return new Response(null, { status: 204, headers });
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", JSON_CONTENT_TYPE);
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "no-store");
  }
  applyCorsHeaders(headers);
  return new Response(JSON.stringify(body), { status, headers });
}

export function methodNotAllowedResponse(allow = CORS_ALLOW_METHODS): Response {
  return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: allow });
}

export function applyCorsHeaders(headers: Headers): void {
  headers.set("Access-Control-Allow-Origin", CORS_ORIGIN);
}
