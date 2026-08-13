import { describe, expect, it } from "vitest";
import {
  AI_RATE_LIMIT,
  estimateCostUsd,
  getRateLimitMaxRequests,
  isRateLimitExceeded,
  isUserSubscribed,
  rateLimitWindowStart,
  shouldChargeCredits,
} from "./aiCostControl";

describe("aiCostControl", () => {
  describe("subscription helpers", () => {
    it("treats active and cancel-at-period-end as subscribed", () => {
      expect(isUserSubscribed({ subscriptionStatus: "active" })).toBe(true);
      expect(
        isUserSubscribed({ subscriptionStatus: "cancel_at_period_end" }),
      ).toBe(true);
      expect(isUserSubscribed({ subscriptionStatus: "past_due" })).toBe(false);
      expect(isUserSubscribed({ subscriptionStatus: null })).toBe(false);
    });

    it("only charges credits for non-subscribers", () => {
      expect(shouldChargeCredits({ subscriptionStatus: "active" })).toBe(false);
      expect(shouldChargeCredits({ subscriptionStatus: null })).toBe(true);
    });
  });

  describe("rate limits", () => {
    it("uses a tighter limit for free users", () => {
      expect(getRateLimitMaxRequests({ subscriptionStatus: null })).toBe(
        AI_RATE_LIMIT.freeMaxRequests,
      );
      expect(getRateLimitMaxRequests({ subscriptionStatus: "active" })).toBe(
        AI_RATE_LIMIT.subscribedMaxRequests,
      );
    });

    it("blocks when recent count reaches the max", () => {
      expect(isRateLimitExceeded(4, 5)).toBe(false);
      expect(isRateLimitExceeded(5, 5)).toBe(true);
      expect(isRateLimitExceeded(6, 5)).toBe(true);
    });

    it("computes a sliding window start", () => {
      const now = 1_700_000_060_000;
      expect(rateLimitWindowStart(now, 60_000).getTime()).toBe(
        1_700_000_000_000,
      );
    });
  });

  describe("estimateCostUsd", () => {
    it("estimates gpt-3.5-turbo cost from token usage", () => {
      // 1M input @ $0.50 + 1M output @ $1.50 = $2.00
      expect(
        estimateCostUsd("gpt-3.5-turbo", {
          promptTokens: 1_000_000,
          completionTokens: 1_000_000,
          totalTokens: 2_000_000,
        }),
      ).toBe(2);
    });

    it("scales down for small requests", () => {
      const cost = estimateCostUsd("gpt-3.5-turbo", {
        promptTokens: 1000,
        completionTokens: 500,
        totalTokens: 1500,
      });
      // 1000/1e6*0.5 + 500/1e6*1.5 = 0.0005 + 0.00075 = 0.00125
      expect(cost).toBe(0.00125);
    });

    it("falls back to conservative rates for unknown models", () => {
      const cost = estimateCostUsd("mystery-model", {
        promptTokens: 1_000_000,
        completionTokens: 0,
        totalTokens: 1_000_000,
      });
      expect(cost).toBe(1);
    });
  });
});
