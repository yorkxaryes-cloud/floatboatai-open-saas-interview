import { SubscriptionStatus } from "../payment/plans";

export const AI_ACTION_GENERATE_SCHEDULE = "generateGptResponse" as const;

export type AiUsageStatus =
  | "pending"
  | "success"
  | "failed"
  | "insufficient_credits";

/** Sliding-window rate limits for AI generate calls. */
export const AI_RATE_LIMIT = {
  windowMs: 60_000,
  /** Free / credit users: tighter to stop burst abuse. */
  freeMaxRequests: 5,
  /** Active subscribers: higher but still bounded (cost + provider limits). */
  subscribedMaxRequests: 20,
} as const;

/**
 * Approximate USD cost per 1M tokens for metering/display.
 * These are intentionally rough and documented as estimates — not billing truth.
 * Update when switching models or when OpenAI pricing changes.
 */
export const MODEL_COST_PER_1M_TOKENS: Record<
  string,
  { input: number; output: number }
> = {
  "gpt-3.5-turbo": { input: 0.5, output: 1.5 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  "gpt-4o": { input: 2.5, output: 10 },
};

type SubscriptionFields = {
  subscriptionStatus: string | null;
};

export function isUserSubscribed(user: SubscriptionFields): boolean {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

export function shouldChargeCredits(user: SubscriptionFields): boolean {
  return !isUserSubscribed(user);
}

export function getRateLimitMaxRequests(user: SubscriptionFields): number {
  return isUserSubscribed(user)
    ? AI_RATE_LIMIT.subscribedMaxRequests
    : AI_RATE_LIMIT.freeMaxRequests;
}

export function isRateLimitExceeded(
  recentRequestCount: number,
  maxRequests: number,
): boolean {
  return recentRequestCount >= maxRequests;
}

export type TokenUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

export function estimateCostUsd(model: string, usage: TokenUsage): number {
  const rates = MODEL_COST_PER_1M_TOKENS[model] ?? {
    input: 1,
    output: 3,
  };
  const inputCost = (usage.promptTokens / 1_000_000) * rates.input;
  const outputCost = (usage.completionTokens / 1_000_000) * rates.output;
  // Round to 6 decimal places for readable logs without float noise.
  return Math.round((inputCost + outputCost) * 1_000_000) / 1_000_000;
}

export function rateLimitWindowStart(
  nowMs: number = Date.now(),
  windowMs: number = AI_RATE_LIMIT.windowMs,
): Date {
  return new Date(nowMs - windowMs);
}
