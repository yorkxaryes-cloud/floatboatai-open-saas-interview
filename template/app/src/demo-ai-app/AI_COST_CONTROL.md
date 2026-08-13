# AI Cost & Abuse Control

Focused interview feature layered on the existing AI Day Scheduler demo.

## What this adds

1. **Atomic credit reservation** — debit with `UPDATE … WHERE credits > 0` *before* the OpenAI call so concurrent requests cannot overspend the last credit.
2. **Failure refund** — if the provider call fails after a debit, the credit is returned and the usage row is marked `failed`.
3. **Sliding-window rate limits** — free users: 5 req / 60s; subscribers: 20 req / 60s. Returns HTTP `429`.
4. **Idempotency keys** — optional client key (`userId + key` unique). Successful results replay without a second charge or OpenAI call; in-flight duplicates return `409`.
5. **`AiUsageLog` audit trail** — tokens, estimated USD cost, status, whether a credit was charged.
6. **Usage panel** on `/demo-app` — credits, rate window, recent calls, estimated spend.

## Design trade-offs

| Choice | Why |
| --- | --- |
| Pre-debit + refund on failure | Closes the concurrent overspend hole documented in the old post-debit flow. Users may briefly see a missing credit during a slow/failed call; we accept that over silent overspend. |
| DB rate limit (not Redis) | Keeps the template dependency-free. Good enough for demo traffic; swap to Redis/Upstash for multi-instance production. |
| Approximate token USD table | Enough for abuse dashboards and product sense; not a billing ledger. |
| Idempotency optional | Existing e2e stays valid; the UI always sends a key for double-submit safety. |

## How to test

```bash
cd template/app
# Unit tests for pure cost-control helpers (no DB / OpenAI required)
npx vitest run --config vitest.unit.config.ts

# After `wasp db migrate-dev` + `wasp start` with OPENAI_API_KEY set:
# - Generate schedules and watch the usage panel / AiUsageLog rows
# - Exhaust credits → 402
# - Burst requests → 429
# - Replay the same idempotencyKey → cached success, no extra debit
```

Existing Playwright credit flow in `template/e2e-tests/tests/demoAppTests.spec.ts` should still pass (402 on 4th free generation).

## Follow-ups

- Per-feature pricing (different actions cost N credits)
- Admin aggregate cost dashboard
- Redis rate limiter + distributed locks for horizontal scale
- Persist provider `request_id` for dispute / support
