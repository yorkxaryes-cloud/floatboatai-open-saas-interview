import { describe, expect, it } from "vitest";
import {
  analyzeBlogPostSeo,
  analyzeImages,
  checkDescription,
  checkTitle,
  countHeadings,
  countInternalLinks,
  wordCount,
} from "./seoChecker";

const base = {
  slug: "sample-post",
  title: "How to Ship SEO-Ready Blog Posts Faster",
  description:
    "A practical checklist for titles, descriptions, headings, banners, and internal links that help search engines and AI crawlers understand your Open SaaS blog.",
  keywords: ["seo", "blog", "open saas"],
  tags: ["seo"],
  authors: ["Dev"],
  body: `
## Why this matters

Use this guide to keep every post crawlable.

![Diagram of crawl path](./diagram.png)

Read the [example guide](/guides/example/) next.
`,
  bannerExists: true,
  siteUrl: "https://docs.example.com",
  canonicalUrl: "https://docs.example.com/blog/sample-post/",
};

describe("seoChecker", () => {
  it("scores a healthy post highly and marks it passed", () => {
    const report = analyzeBlogPostSeo(base);
    expect(report.score).toBeGreaterThanOrEqual(90);
    expect(report.passed).toBe(true);
    expect(report.findings.filter((f) => f.severity === "critical")).toHaveLength(
      0,
    );
  });

  it("flags missing description as critical", () => {
    const findings = checkDescription(undefined);
    expect(findings[0]?.id).toBe("description-missing");
    expect(findings[0]?.severity).toBe("critical");
  });

  it("flags empty titles as critical", () => {
    expect(checkTitle("").some((f) => f.id === "title-missing")).toBe(true);
  });

  it("detects heading structure", () => {
    expect(countHeadings("# Title\n\n## Section\n\n### Detail")).toEqual({
      h1: 1,
      h2: 1,
    });
  });

  it("detects missing image alt text", () => {
    expect(analyzeImages("![](./x.png)\n![ok](./y.png)")).toEqual({
      total: 2,
      missingAlt: 1,
    });
  });

  it("counts internal links and ignores images", () => {
    const body =
      "[docs](/guides/example/)\n![img](/x.png)\n[external](https://example.com)";
    expect(countInternalLinks(body)).toBe(1);
  });

  it("counts words without markdown noise", () => {
    expect(wordCount("Hello **world** and `code`")).toBe(3);
  });

  it("fails placeholder site + missing banner + thin body", () => {
    const report = analyzeBlogPostSeo({
      ...base,
      description: undefined,
      body: "Hello",
      bannerExists: false,
      siteUrl: "https://your-site.com",
      keywords: undefined,
    });
    expect(report.passed).toBe(false);
    expect(report.findings.some((f) => f.id === "description-missing")).toBe(
      true,
    );
    expect(report.findings.some((f) => f.id === "banner-missing")).toBe(true);
    expect(report.findings.some((f) => f.id === "site-placeholder")).toBe(true);
  });
});
