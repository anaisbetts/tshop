import { useEffect, useState } from "react";

export type AdminRoute =
  | { name: "overview" }
  | { name: "apps" }
  | { name: "app-new" }
  | { name: "app-detail"; packageName: string; tab?: string }
  | { name: "categories" }
  | { name: "capability-tags" }
  | { name: "quarantine" }
  | { name: "publish" }
  | { name: "alerts" }
  | { name: "crashes" }
  | { name: "audit" }
  | { name: "client-releases" }
  | { name: "system" };

const listeners = new Set<() => void>();

export function parseAdminPath(pathname: string, search = ""): AdminRoute {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/") {
    return { name: "overview" };
  }
  if (clean === "/apps") {
    return { name: "apps" };
  }
  if (clean === "/apps/new") {
    return { name: "app-new" };
  }
  if (clean.startsWith("/apps/")) {
    const pkg = decodeURIComponent(clean.slice("/apps/".length));
    const params = new URLSearchParams(search);
    const tab = params.get("tab") ?? undefined;
    return { name: "app-detail", packageName: pkg, tab };
  }
  if (clean === "/categories") {
    return { name: "categories" };
  }
  if (clean === "/capability-tags") {
    return { name: "capability-tags" };
  }
  if (clean === "/quarantine") {
    return { name: "quarantine" };
  }
  if (clean === "/publish") {
    return { name: "publish" };
  }
  if (clean === "/alerts") {
    return { name: "alerts" };
  }
  if (clean === "/crashes") {
    return { name: "crashes" };
  }
  if (clean === "/audit") {
    return { name: "audit" };
  }
  if (clean === "/client-releases") {
    return { name: "client-releases" };
  }
  if (clean === "/system") {
    return { name: "system" };
  }
  return { name: "overview" };
}

export function navigateTo(path: string): void {
  if (window.location.pathname + window.location.search === path) {
    return;
  }
  window.history.pushState(null, "", path);
  for (const listener of listeners) {
    listener();
  }
}

export function useAdminRoute(): AdminRoute {
  const [route, setRoute] = useState<AdminRoute>(() =>
    parseAdminPath(window.location.pathname, window.location.search),
  );

  useEffect(() => {
    const update = (): void => {
      setRoute(
        parseAdminPath(window.location.pathname, window.location.search),
      );
    };
    listeners.add(update);
    window.addEventListener("popstate", update);
    return () => {
      listeners.delete(update);
      window.removeEventListener("popstate", update);
    };
  }, []);

  return route;
}
