import { useEffect, useState } from "react";

export interface Route {
  path: string;
  segments: string[];
}

function readRoute(): Route {
  const raw = window.location.hash.replace(/^#\/?/, "");
  const path = raw.split("?")[0] ?? "";
  const segments = path.split("/").filter(Boolean).map(decodeURIComponent);
  return { path, segments };
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => readRoute());

  useEffect(() => {
    const onChange = () => setRoute(readRoute());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return route;
}

export function navigate(path: string): void {
  const next = `#/${path.replace(/^\/+/, "")}`;
  if (window.location.hash === next) return;
  window.location.hash = next;
}

export function isActive(route: Route, base: string): boolean {
  return route.segments[0] === base;
}
