#!/usr/bin/env node
/**
 * CI / local SEO quality gate for Starlight blog posts under src/content/docs/blog.
 *
 * Usage:
 *   node --experimental-strip-types scripts/check-blog-seo.mts
 *   npm run seo:check
 *   npm run seo:check -- --json
 *   npm run seo:check -- --strict-site
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzeBlogPostSeo,
  type BlogSeoReport,
} from "../src/lib/seoChecker.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const blogRoot = path.resolve(__dirname, "..");
const postsDir = path.join(blogRoot, "src/content/docs/blog");
const bannersDir = path.join(blogRoot, "public/banner-images");

const args = new Set(process.argv.slice(2));
const asJson = args.has("--json");
const strictSite = args.has("--strict-site");

type Frontmatter = Record<string, unknown>;

function parseFrontmatter(raw: string): { data: Frontmatter; body: string } {
  if (!raw.startsWith("---")) {
    return { data: {}, body: raw };
  }
  const end = raw.indexOf("\n---", 3);
  if (end === -1) {
    return { data: {}, body: raw };
  }
  const fm = raw.slice(3, end).trim();
  const body = raw.slice(end + 4).replace(/^\s*/, "");
  const data: Frontmatter = {};
  const lines = fm.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const match = /^([\w-]+):\s*(.*)$/.exec(line);
    if (!match) {
      i += 1;
      continue;
    }
    const key = match[1]!;
    const value = match[2]!;
    if (value === "" || value === "|" || value === ">") {
      const collected: string[] = [];
      i += 1;
      while (
        i < lines.length &&
        (/^\s+-/.test(lines[i]!) || /^\s+\S/.test(lines[i]!))
      ) {
        collected.push(lines[i]!);
        i += 1;
      }
      if (collected.some((l) => /^\s+-/.test(l))) {
        data[key] = collected
          .filter((l) => /^\s+-/.test(l))
          .map((l) =>
            l
              .replace(/^\s+-\s*/, "")
              .replace(/^["']|["']$/g, "")
              .trim(),
          );
      } else {
        data[key] = collected.map((l) => l.trim()).join(" ");
      }
      continue;
    }
    if (value.startsWith("[")) {
      try {
        data[key] = JSON.parse(value.replace(/'/g, '"'));
      } catch {
        data[key] = value
          .replace(/^\[|\]$/g, "")
          .split(",")
          .map((s) => s.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean);
      }
    } else {
      data[key] = value.replace(/^["']|["']$/g, "");
    }
    i += 1;
  }
  return { data, body };
}

function readSiteUrl(): string | undefined {
  const configPath = path.join(blogRoot, "astro.config.mjs");
  const src = readFileSync(configPath, "utf8");
  const match = /site:\s*["']([^"']+)["']/.exec(src);
  return match?.[1];
}

function slugFromFilename(filename: string): string {
  return filename.replace(/\.mdx?$/, "");
}

function recomputePass(report: BlogSeoReport): BlogSeoReport {
  const rawScore = report.findings.reduce((s, f) => s - f.penalty, 100);
  const score = Math.max(0, Math.min(100, rawScore));
  const hasCritical = report.findings.some((f) => f.severity === "critical");
  return {
    ...report,
    score,
    passed: !hasCritical && score >= 70,
  };
}

const siteUrl = readSiteUrl();
const files = readdirSync(postsDir).filter((f) => /\.mdx?$/.test(f));

if (files.length === 0) {
  console.error(`No blog posts found in ${postsDir}`);
  process.exit(1);
}

const reports: BlogSeoReport[] = [];
for (const file of files) {
  const raw = readFileSync(path.join(postsDir, file), "utf8");
  const { data, body } = parseFrontmatter(raw);
  const slug = slugFromFilename(file);
  const bannerExists = existsSync(path.join(bannersDir, `${slug}.webp`));
  const canonicalUrl =
    siteUrl && !/your-site\.com/i.test(siteUrl)
      ? new URL(
          `/blog/${slug}/`,
          siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`,
        ).href
      : undefined;

  let report = analyzeBlogPostSeo({
    slug,
    title: String(data.title ?? ""),
    description:
      typeof data.description === "string" ? data.description : undefined,
    keywords: Array.isArray(data.keywords)
      ? (data.keywords as string[])
      : undefined,
    tags: Array.isArray(data.tags) ? (data.tags as string[]) : undefined,
    authors: data.authors,
    date: typeof data.date === "string" ? data.date : undefined,
    body,
    bannerExists,
    siteUrl,
    canonicalUrl,
  });

  if (!strictSite) {
    report = recomputePass({
      ...report,
      findings: report.findings.filter((f) => f.id !== "site-placeholder"),
    });
  }

  reports.push(report);
}

if (asJson) {
  console.log(JSON.stringify({ siteUrl, reports }, null, 2));
} else {
  console.log(`Blog SEO check — ${reports.length} post(s)\n`);
  for (const report of reports) {
    const badge = report.passed ? "PASS" : "FAIL";
    console.log(`[${badge}] ${report.slug} — score ${report.score}/100`);
    for (const finding of report.findings) {
      console.log(
        `  - (${finding.severity}) ${finding.message} → ${finding.suggestion}`,
      );
    }
    console.log("");
  }
}

const failed = reports.filter((r) => !r.passed);
if (failed.length > 0) {
  console.error(
    `${failed.length} post(s) failed SEO quality checks. See src/lib/seoChecker.ts for rules.`,
  );
  process.exit(1);
}
