/**
 * Pure Blog SEO quality checker — no Astro/Wasp runtime required.
 * Used by the CLI gate (`scripts/check-blog-seo.mjs`) and unit tests.
 */

export type SeoSeverity = "critical" | "warning" | "info";

export type SeoFinding = {
  id: string;
  severity: SeoSeverity;
  message: string;
  suggestion: string;
  penalty: number;
};

export type BlogSeoInput = {
  slug: string;
  title: string;
  description?: string;
  keywords?: string[];
  tags?: string[];
  authors?: unknown;
  date?: string | Date;
  /** Markdown body without frontmatter. */
  body: string;
  /** Absolute or site-relative canonical URL if known. */
  canonicalUrl?: string;
  /** Whether `public/banner-images/<slug>.webp` exists. */
  bannerExists: boolean;
  /** Site origin from astro.config `site` (e.g. https://docs.example.com). */
  siteUrl?: string;
};

export type BlogSeoReport = {
  slug: string;
  score: number;
  findings: SeoFinding[];
  passed: boolean;
};

export const SEO_LIMITS = {
  titleMin: 30,
  titleMax: 60,
  descriptionMin: 50,
  descriptionMax: 160,
  minInternalLinks: 1,
  minH2: 1,
  minWordCount: 100,
  criticalFailScore: 70,
} as const;

const SEVERITY_ORDER: Record<SeoSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

export function analyzeBlogPostSeo(input: BlogSeoInput): BlogSeoReport {
  const findings: SeoFinding[] = [
    ...checkTitle(input.title),
    ...checkDescription(input.description),
    ...checkCanonical(input),
    ...checkHeadings(input),
    ...checkImages(input.body),
    ...checkInternalLinks(input.body),
    ...checkBanner(input),
    ...checkKeywords(input),
    ...checkAuthors(input.authors),
    ...checkWordCount(input.body),
  ];

  findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      b.penalty - a.penalty,
  );

  const rawScore = findings.reduce((score, f) => score - f.penalty, 100);
  const score = Math.max(0, Math.min(100, rawScore));
  const hasCritical = findings.some((f) => f.severity === "critical");
  const passed = !hasCritical && score >= SEO_LIMITS.criticalFailScore;

  return { slug: input.slug, score, findings, passed };
}

export function checkTitle(title: string): SeoFinding[] {
  const length = [...title.trim()].length;
  if (!title.trim()) {
    return [
      {
        id: "title-missing",
        severity: "critical",
        message: "Title is missing.",
        suggestion: "Add a clear, descriptive title (about 30–60 characters).",
        penalty: 25,
      },
    ];
  }
  if (length < SEO_LIMITS.titleMin) {
    return [
      {
        id: "title-short",
        severity: "warning",
        message: `Title is short (${length} chars).`,
        suggestion: `Aim for ${SEO_LIMITS.titleMin}–${SEO_LIMITS.titleMax} characters with a primary keyword near the front.`,
        penalty: 8,
      },
    ];
  }
  if (length > SEO_LIMITS.titleMax) {
    return [
      {
        id: "title-long",
        severity: "warning",
        message: `Title is long (${length} chars) and may truncate in SERPs.`,
        suggestion: `Keep titles ≤ ${SEO_LIMITS.titleMax} characters.`,
        penalty: 6,
      },
    ];
  }
  return [];
}

export function checkDescription(description?: string): SeoFinding[] {
  const value = description?.trim() ?? "";
  if (!value) {
    return [
      {
        id: "description-missing",
        severity: "critical",
        message: "Meta description is missing.",
        suggestion: `Add a frontmatter \`description\` of ${SEO_LIMITS.descriptionMin}–${SEO_LIMITS.descriptionMax} characters.`,
        penalty: 20,
      },
    ];
  }
  const length = [...value].length;
  if (length < SEO_LIMITS.descriptionMin) {
    return [
      {
        id: "description-short",
        severity: "warning",
        message: `Description is short (${length} chars).`,
        suggestion: `Expand to at least ${SEO_LIMITS.descriptionMin} characters.`,
        penalty: 8,
      },
    ];
  }
  if (length > SEO_LIMITS.descriptionMax) {
    return [
      {
        id: "description-long",
        severity: "warning",
        message: `Description is long (${length} chars).`,
        suggestion: `Trim to ≤ ${SEO_LIMITS.descriptionMax} characters to avoid SERP truncation.`,
        penalty: 5,
      },
    ];
  }
  return [];
}

export function checkCanonical(input: BlogSeoInput): SeoFinding[] {
  const findings: SeoFinding[] = [];
  if (!input.siteUrl || /your-site\.com/i.test(input.siteUrl)) {
    findings.push({
      id: "site-placeholder",
      severity: "warning",
      message: "Astro `site` looks like a placeholder.",
      suggestion:
        "Set `site` in astro.config.mjs to your production origin so canonicals and OG URLs resolve correctly.",
      penalty: 10,
    });
  }
  if (input.canonicalUrl) {
    try {
      const url = new URL(input.canonicalUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        findings.push({
          id: "canonical-invalid",
          severity: "critical",
          message: "Canonical URL must be http(s).",
          suggestion: "Use an absolute https:// canonical URL.",
          penalty: 15,
        });
      }
    } catch {
      findings.push({
        id: "canonical-invalid",
        severity: "critical",
        message: "Canonical URL is not a valid absolute URL.",
        suggestion: "Provide a full absolute URL for the post canonical.",
        penalty: 15,
      });
    }
  }
  return findings;
}

export function countHeadings(body: string): { h1: number; h2: number } {
  const lines = body.split(/\r?\n/);
  let h1 = 0;
  let h2 = 0;
  for (const line of lines) {
    if (/^#\s+\S/.test(line)) h1 += 1;
    else if (/^##\s+\S/.test(line)) h2 += 1;
  }
  // HTML headings
  h1 += (body.match(/<h1\b[^>]*>/gi) ?? []).length;
  h2 += (body.match(/<h2\b[^>]*>/gi) ?? []).length;
  return { h1, h2 };
}

export function checkHeadings(input: BlogSeoInput): SeoFinding[] {
  const { h1, h2 } = countHeadings(input.body);
  const findings: SeoFinding[] = [];

  // Starlight/blog layouts already render the frontmatter title as the page H1.
  // Extra markdown H1s create duplicate H1s — warn rather than require a body H1.
  if (h1 > 0) {
    findings.push({
      id: "h1-in-body",
      severity: "warning",
      message: `Body contains ${h1} H1 heading(s).`,
      suggestion:
        "Keep a single page H1 from the title; start body sections with H2.",
      penalty: 8,
    });
  }
  if (h2 < SEO_LIMITS.minH2) {
    findings.push({
      id: "h2-missing",
      severity: "warning",
      message: "No H2 headings found in the body.",
      suggestion: "Add H2 sections to improve scannability and snippet eligibility.",
      penalty: 8,
    });
  }
  return findings;
}

export type ImageAltInfo = { total: number; missingAlt: number };

export function analyzeImages(body: string): ImageAltInfo {
  const mdImages = [...body.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
  const htmlImages = [...body.matchAll(/<img\b[^>]*>/gi)];
  let missingAlt = 0;
  for (const match of mdImages) {
    if (!match[1]?.trim()) missingAlt += 1;
  }
  for (const tag of htmlImages) {
    const alt = tag[0].match(/\balt\s*=\s*(["'])(.*?)\1/i);
    if (!alt || !alt[2].trim()) missingAlt += 1;
  }
  return { total: mdImages.length + htmlImages.length, missingAlt };
}

export function checkImages(body: string): SeoFinding[] {
  const { total, missingAlt } = analyzeImages(body);
  if (total === 0) {
    return [
      {
        id: "images-none",
        severity: "info",
        message: "No content images found.",
        suggestion: "Consider adding a relevant image with descriptive alt text.",
        penalty: 0,
      },
    ];
  }
  if (missingAlt > 0) {
    return [
      {
        id: "images-missing-alt",
        severity: "warning",
        message: `${missingAlt}/${total} image(s) missing alt text.`,
        suggestion: "Add concise, descriptive alt text to every image.",
        penalty: Math.min(15, missingAlt * 3),
      },
    ];
  }
  return [];
}

export function countInternalLinks(body: string): number {
  const mdLinks = [...body.matchAll(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g)];
  let count = 0;
  for (const match of mdLinks) {
    const href = match[2]?.trim() ?? "";
    if (!href || href.startsWith("#")) continue;
    if (
      href.startsWith("/") ||
      href.startsWith("./") ||
      href.startsWith("../") ||
      (!/^https?:\/\//i.test(href) && !href.startsWith("mailto:"))
    ) {
      count += 1;
    }
  }
  const htmlLinks = [...body.matchAll(/<a\b[^>]*href\s*=\s*(["'])(.*?)\1[^>]*>/gi)];
  for (const match of htmlLinks) {
    const href = match[2]?.trim() ?? "";
    if (!href || href.startsWith("#") || href.startsWith("mailto:")) continue;
    if (
      href.startsWith("/") ||
      href.startsWith("./") ||
      href.startsWith("../") ||
      !/^https?:\/\//i.test(href)
    ) {
      count += 1;
    }
  }
  return count;
}

export function checkInternalLinks(body: string): SeoFinding[] {
  const count = countInternalLinks(body);
  if (count < SEO_LIMITS.minInternalLinks) {
    return [
      {
        id: "internal-links-low",
        severity: "warning",
        message: `Only ${count} internal link(s) found.`,
        suggestion:
          "Add at least one internal link to related docs/blog posts to improve crawl paths.",
        penalty: 8,
      },
    ];
  }
  return [];
}

export function checkBanner(input: BlogSeoInput): SeoFinding[] {
  if (input.bannerExists) return [];
  return [
    {
      id: "banner-missing",
      severity: "warning",
      message: `Missing social banner at public/banner-images/${input.slug}.webp.`,
      suggestion:
        "Add a 1200×630 webp banner so og:image / twitter:image are post-specific.",
      penalty: 10,
    },
  ];
}

export function checkKeywords(input: BlogSeoInput): SeoFinding[] {
  const keywords = input.keywords ?? [];
  if (keywords.length === 0) {
    return [
      {
        id: "keywords-missing",
        severity: "info",
        message: "No frontmatter keywords.",
        suggestion:
          "Add a `keywords` array for article:tag / JSON-LD keyword signals (tags alone are a weaker fallback).",
        penalty: 2,
      },
    ];
  }
  return [];
}

export function checkAuthors(authors: unknown): SeoFinding[] {
  const hasAuthor =
    (typeof authors === "string" && authors.trim().length > 0) ||
    (Array.isArray(authors) && authors.length > 0) ||
    (typeof authors === "object" &&
      authors !== null &&
      "name" in authors &&
      typeof (authors as { name?: unknown }).name === "string");

  if (!hasAuthor) {
    return [
      {
        id: "authors-missing",
        severity: "warning",
        message: "No authors declared in frontmatter.",
        suggestion: "Set `authors` for E-E-A-T and BlogPosting JSON-LD.",
        penalty: 6,
      },
    ];
  }
  return [];
}

export function wordCount(body: string): number {
  const withoutCode = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_\-]+/g, " ");
  return withoutCode
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean).length;
}

export function checkWordCount(body: string): SeoFinding[] {
  const words = wordCount(body);
  if (words < SEO_LIMITS.minWordCount) {
    return [
      {
        id: "content-thin",
        severity: "warning",
        message: `Thin content (~${words} words).`,
        suggestion: `Aim for at least ${SEO_LIMITS.minWordCount} substantive words.`,
        penalty: 10,
      },
    ];
  }
  return [];
}
