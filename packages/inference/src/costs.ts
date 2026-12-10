export interface TokenPrice {
  inputPerMillion: number;
  cachedInputPerMillion: number;
  outputPerMillion: number;
}

const PRICES: Array<{ match: (provider: string, model: string) => boolean; price: TokenPrice }> = [
  {
    match: (provider, model) => provider === "subconscious" && model.toLowerCase().includes("marathon"),
    price: { inputPerMillion: 0.3, cachedInputPerMillion: 0.007, outputPerMillion: 1.2 },
  },
  {
    match: (provider) => provider === "subconscious",
    price: { inputPerMillion: 0.27, cachedInputPerMillion: 0.0063, outputPerMillion: 1.08 },
  },
  {
    match: (provider, model) => provider === "anthropic" && model.toLowerCase().includes("haiku"),
    price: { inputPerMillion: 0.1, cachedInputPerMillion: 0.01, outputPerMillion: 0.5 },
  },
  {
    match: (provider, model) => provider === "anthropic" && model.toLowerCase().includes("sonnet"),
    price: { inputPerMillion: 2, cachedInputPerMillion: 0.2, outputPerMillion: 10 },
  },
  {
    match: (provider) => provider === "deepseek",
    price: { inputPerMillion: 0.27, cachedInputPerMillion: 0.07, outputPerMillion: 1.1 },
  },
];

export function priceFor(provider: string, model: string): TokenPrice {
  for (const entry of PRICES) {
    if (entry.match(provider, model)) return entry.price;
  }
  return { inputPerMillion: 0, cachedInputPerMillion: 0, outputPerMillion: 0 };
}

export function estimateCostUsd(input: {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
}): number {
  const price = priceFor(input.provider, input.model);
  const cached = Math.min(input.cachedInputTokens ?? 0, input.inputTokens);
  const fresh = Math.max(0, input.inputTokens - cached);
  const cost =
    (fresh / 1_000_000) * price.inputPerMillion +
    (cached / 1_000_000) * price.cachedInputPerMillion +
    (input.outputTokens / 1_000_000) * price.outputPerMillion;
  return Math.round(cost * 100_000_000) / 100_000_000;
}
