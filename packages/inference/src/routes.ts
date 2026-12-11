import type { InferenceTask } from "./types.js";

export const defaultRoutes: Record<string, string[]> = {
  reply: ["subconscious", "anthropic", "deepseek"],
  extract: ["subconscious", "anthropic", "deepseek"],
  summary: ["subconscious", "anthropic", "deepseek"],
  photo: ["subconscious", "anthropic", "deepseek"],
};

export function routeFor(task: InferenceTask, routes: Record<string, string[]> = defaultRoutes): string[] {
  return routes[task] ?? defaultRoutes[task] ?? [];
}
