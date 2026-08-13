# Blog SEO Quality Checker

Interview feature for the Astro/Starlight blog in `template/blog`.

## What this adds

1. **Pure SEO rules engine** (`src/lib/seoChecker.ts`) — title, description, headings, image alt, internal links, banner file, keywords, authors, word count.
2. **CI gate** (`npm run seo:check`) — audits every markdown post and fails on critical issues / low scores.
3. **Technical SEO backfill** so checked fields actually ship in HTML:
   - `BlogPosting` + `BreadcrumbList` JSON-LD
   - `keywords` / `article:tag` meta
   - `public/robots.txt`
   - optional `keywords` in the content collection schema

## Design trade-offs

| Choice | Why |
| --- | --- |
| Operate on the real Starlight blog (not a toy app / not a DB CMS) | Matches how Open SaaS actually publishes content today. |
| Pure engine + CLI | Same rules in unit tests and CI; no Astro runtime required to gate PRs. |
| Warnings vs critical | Missing description is a hard fail; title length / thin content are scored warnings so authors can iterate. |
| Ignore placeholder `site` unless `--strict-site` | Template ships with `https://your-site.com`; local/CI still useful before rebrand. |

## How to test

```bash
cd template/blog
npm install
npm test          # vitest unit tests for the rules engine
npm run seo:check # audit all posts (exit 1 on failure)
npm run seo:check -- --json
npm run seo:check -- --strict-site
```

## Follow-ups

- Fail CI only on newly changed posts (git diff mode)
- PR bot comment with per-slug score deltas
- Sync the same checker into `opensaas-sh/blog`
- Enforce a minimum score before `astro build`
